/**
 * Verwalter → Server: die Kind-Schalter setzen (`POST /child-settings`).
 *
 * Obergrenze für Anruf-Teilnehmer (`max_call_participants`) und „Spitzname
 * selbst ändern" (`nickname_self_edit`). Anders als die Verwalter-Einstellungen
 * aus `guardian-settings-send.ts` sind das keine E2E-Zustellungen ans
 * Kind-Gerät, sondern Server-Wahrheit: der Deckel gated den Haus-Beitritt.
 * 4703f: der frühere Schalter „Anrufe" (`calls_enabled`) ist weg; sein Platz
 * im signierten String bleibt als `calls_enabled=-` stehen (Form des Kerns).
 *
 * 986: Der Aufruf ist ECDSA-signiert — vorher genügte dem Server der nackte
 * ID-Vergleich („steht die mitgeschickte `parent_id` in einem der beiden
 * Verwalter-Plätze des Kindes?"). Geräte-IDs sind keine Geheimnisse, also konnte
 * jeder, der eine Kind-ID und die ID eines ihrer Verwalter kannte, dem Kind ohne
 * jeden Nachweis die Schalter umlegen. Jetzt gilt hier derselbe Nachweis wie
 * bei `/child-settings/update`: Signatur des Verwalters + EUDI-bestätigtes
 * Verwalter-Gerät. Der Server weist Unsigniertes hart ab (400/403) — es gibt
 * keinen Übergangs-Modus.
 */

import { signData } from "@/app/auth/crypto";
import { getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

export interface ChildSwitchValues {
  /** „Spitzname selbst ändern" — das Kind darf seinen Spitznamen selbst setzen. */
  nickname_self_edit?: boolean;
  /** Obergrenze für Anruf-Teilnehmer (der Server klemmt auf 2 … Mesh-Cap). */
  max_call_participants?: number;
}

/**
 * Kanonische, mitsignierte Form der Schalter. Ein nicht gesetztes Feld
 * (`undefined`) zählt als `-` (= dieser Aufruf rührt den Schalter nicht an) —
 * genau wie der Server, der nur definierte Felder schreibt.
 *
 * Die Werte hängen mit in der Signatur, damit ein abgefangener Aufruf nicht
 * innerhalb des 5-Minuten-Fensters auf einen anderen Schalter ummünzbar ist
 * (Deckel 8 → 2). Spiegelbild von `childSwitchesSignedValues` in
 * `signaling-server/server.js` — beide Seiten müssen zeichengleich bleiben,
 * sonst scheitert jede Anfrage mit `invalid_signature`.
 */
export function childSwitchesSignedValues(values: ChildSwitchValues): string {
  // 3900g: the string is the core's (card 2, part `guardianAdmission`).
  return queryCard<string>(CoreCard.Account, { guardianAdmission: { q: "switchValues", values: { ...values } } });
}

/**
 * Setzt die übergebenen Schalter signiert am Server. Wirft nur bei Netz-/
 * Signatur-Fehlern; die Server-Antwort gibt der Aufrufer selbst aus (`resp.ok`).
 */
/** The string the guardian signs for the child's switches. */
export function childSwitchesSigned(childId: string, values: ChildSwitchValues, timestamp: string): string {
  // 4456bt: the signed string and the body are the core's (card 2, part `guardianAdmission`).
  return queryCard<string>(CoreCard.Account, { guardianAdmission: { q: "switchesSigned", child: String(childId), values: { ...values }, timestamp: String(timestamp) } });
}

/** The body of `POST /child-settings`. */
export function childSwitchesBody(childId: string, parentId: string, values: ChildSwitchValues, signature: string, timestamp: string): string {
  return queryCard<string>(CoreCard.Account, {
    guardianAdmission: { q: "switchesBody", child: String(childId), parent: String(parentId), values: JSON.stringify(values ?? {}), signature: String(signature), timestamp: String(timestamp) },
  });
}

export async function postChildSwitches(
  identity: UserIdentity,
  childId: string,
  values: ChildSwitchValues,
): Promise<Response> {
  const timestamp = new Date().toISOString();
  const signature = await signData(getSigningKey(identity), childSwitchesSigned(childId, values, timestamp));
  return fetch('/child-settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: childSwitchesBody(childId, identity.deviceId, values, signature, timestamp),
  });
}
