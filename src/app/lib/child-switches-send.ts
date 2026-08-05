/**
 * Verwalter → Server: die drei Kind-Schalter setzen (`POST /child-settings`).
 *
 * Anrufen an/aus (`calls_enabled`), Obergrenze für Anruf-Teilnehmer
 * (`max_call_participants`) und „Spitzname selbst ändern" (`nickname_self_edit`).
 * Anders als die Verwalter-Einstellungen aus `guardian-settings-send.ts` sind das
 * keine E2E-Zustellungen ans Kind-Gerät, sondern Server-Wahrheit: `calls_enabled`
 * gated Weck-Ruf und Haus-Beitritt direkt am Server.
 *
 * 986: Der Aufruf ist ECDSA-signiert — vorher genügte dem Server der nackte
 * ID-Vergleich („steht die mitgeschickte `parent_id` in einem der beiden
 * Verwalter-Plätze des Kindes?"). Geräte-IDs sind keine Geheimnisse, also konnte
 * jeder, der eine Kind-ID und die ID eines ihrer Verwalter kannte, dem Kind ohne
 * jeden Nachweis das Anrufen abschalten. Jetzt gilt hier derselbe Nachweis wie
 * bei `/child-settings/update`: Signatur des Verwalters + EUDI-bestätigtes
 * Verwalter-Gerät. Der Server weist Unsigniertes hart ab (400/403) — es gibt
 * keinen Übergangs-Modus.
 */

import { signData } from "@/app/auth/crypto";
import { getSigningKey, type UserIdentity } from "@/app/auth/identity";

export interface ChildSwitchValues {
  /** „Spitzname selbst ändern" — das Kind darf seinen Spitznamen selbst setzen. */
  nickname_self_edit?: boolean;
  /** Anrufen an/aus — aus heißt ausnahmslos aus (eingehend wie ausgehend). */
  calls_enabled?: boolean;
  /** Obergrenze für Anruf-Teilnehmer (der Server klemmt auf 2 … Mesh-Cap). */
  max_call_participants?: number;
}

/**
 * Kanonische, mitsignierte Form der drei Schalter. Ein nicht gesetztes Feld
 * (`undefined`) zählt als `-` (= dieser Aufruf rührt den Schalter nicht an) —
 * genau wie der Server, der nur definierte Felder schreibt.
 *
 * Die Werte hängen mit in der Signatur, damit ein abgefangener Aufruf nicht
 * innerhalb des 5-Minuten-Fensters auf einen anderen Schalter ummünzbar ist
 * (Anrufe an → aus). Spiegelbild von `childSwitchesSignedValues` in
 * `signaling-server/server.js` — beide Seiten müssen zeichengleich bleiben,
 * sonst scheitert jede Anfrage mit `invalid_signature`.
 */
export function childSwitchesSignedValues(values: ChildSwitchValues): string {
  const flag = (v: boolean | undefined) => (v === undefined ? '-' : (v ? '1' : '0'));
  const num = (v: number | undefined) => (v === undefined ? '-' : String(v));
  return `nickname_self_edit=${flag(values.nickname_self_edit)}`
    + `|calls_enabled=${flag(values.calls_enabled)}`
    + `|max_call_participants=${num(values.max_call_participants)}`;
}

/**
 * Setzt die übergebenen Schalter signiert am Server. Wirft nur bei Netz-/
 * Signatur-Fehlern; die Server-Antwort gibt der Aufrufer selbst aus (`resp.ok`).
 */
export async function postChildSwitches(
  identity: UserIdentity,
  childId: string,
  values: ChildSwitchValues,
): Promise<Response> {
  const timestamp = new Date().toISOString();
  const signature = await signData(
    getSigningKey(identity),
    childId + 'child_settings' + childSwitchesSignedValues(values) + timestamp,
  );
  return fetch('/child-settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      child_id: childId,
      parent_id: identity.deviceId,
      ...values,
      signature,
      timestamp,
    }),
  });
}
