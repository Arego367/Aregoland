/**
 * The probe at the guardian bridge — what a child's request and a guardian's
 * ANSWER really did, on BOTH devices (cover sheets 2025 and 2170, Card 11.45).
 *
 * WHY IT IS NEEDED. Support #128: a father invites his children into a group.
 * On their devices the invitation stands and says the guardian has to confirm.
 * With him nothing ever arrives. The diagnostics he sent along had categories
 * for calls, delivery, push, device sync and Alltag — and for the bridge the
 * report was about, not a single line. From the guardian device nobody could
 * see whether a request ever arrived, from the child device nobody whether one
 * ever went out. Both sides were silent about the same thing (**P14**).
 *
 * 2025 closed the REQUEST direction. The ANSWER direction stayed dark, and
 * 2170 is the report from the other half: „I confirm the two group invitations
 * on the Windows app and nothing happens" (noticed at 1705). The guardian's yes
 * travels through a hold-and-pull outbox and is checked on the child device by
 * a chain of ten early exits, every one of them silent — a `console.warn` that
 * the production build drops, or nothing at all. So even a fresh diagnosis
 * could not answer that sentence.
 *
 * THE FOUR SIDES, and what each writes. The arrow points the way the package
 * travels; who writes the line is named first:
 *
 *  - **Child, request** ({@link logGuardianOut}) — `child→guardian`: queued or
 *    refused and why, sent to how many guardian devices, acknowledged, cleared
 *    away. That is the way `guardian-relay-outbox.ts` goes.
 *  - **Guardian, request** ({@link logGuardianIn}) — `guardian←child`: arrived,
 *    opened or not, filed or discarded and why, acknowledged. That is the way
 *    through `handleGuardianRelay` in `use-child-actions.ts`.
 *  - **Guardian, answer** ({@link logGuardianAnswerOut}) — `guardian→child`:
 *    queued or not held, handed to the relay, for how many child devices the
 *    same yes is waiting, acknowledged, dropped as outdated, given up. That is
 *    `guardian-delivery-outbox.ts`, for every kind it carries.
 *  - **Child, answer** ({@link logGuardianAnswerIn}) — `child←guardian`: which
 *    of the exits the yes fell out at, or that it was applied and acknowledged.
 *    That is `handleChildGroupJoinApproved` and its siblings.
 *
 * WHAT NEVER GOES IN, and that is not caution but the promise of these probes
 * (**R2**, **S2**): no name, no group name, no text, no identifier of a person.
 * There stands only: which KIND of package, in which DIRECTION, with which
 * RESULT. How many devices were served is a number — it tells the person
 * whether their second device is known at all, and says nothing about anybody
 * else.
 *
 * The kind itself is the word from the wire and therefore English like the code
 * — the `t` value of the envelope for a request (`group_join_request`,
 * `space_join_request`, …), the `type` of the package for an answer
 * (`child_group_join_approved`, …). The same words that stand in `relayKey`, in
 * the outbox and in the child's dispatch branch, so a line here and a line
 * there mean the same thing (**A22**). The delivery KEY is deliberately not the
 * kind: it carries the group or contact identifier (`groupjoin:<groupId>`), and
 * that is exactly what never travels.
 */

import { logDiag } from "@/app/lib/diagnostics";

/** Die Sorte einer Bitte — der `t`-Wert des Umschlags, oder `?` wenn keiner dastand. */
export function relayKind(payload: unknown): string {
  const t = (payload && typeof payload === "object" ? (payload as Record<string, unknown>).t : null);
  // 2941i: Nur die Gestalt eines Sorten-Namens kommt in den teilbaren
  // Mitschnitt. `t` setzt der Absender — bei einer unbekannten Sorte stand
  // sonst jeder beliebige Text (lang, mit Namen, mit Zeilenumbruch) wörtlich
  // in der Diagnose, die zum Weitergeben gebaut ist.
  if (typeof t !== "string" || !t) return "?";
  return /^[a-z][a-z0-9_]{0,47}$/.test(t) ? t : "(ungültige Sorte)";
}

/**
 * Kind-Seite. `ergebnis` ist ein kurzes, technisches Wort — `queued`,
 * `queued_stub`, `refused_too_big`, `refused_not_stored`, `refused_reserve`,
 * `sent`, `seal_failed`, `acked`, `ack_without_size`, `held_no_account_size`,
 * `held_devices_missing`, `dropped_object_gone`, `done`.
 *
 * Die drei mit `refused_` sagen VERSCHIEDENE Dinge, und das ist der Punkt:
 * `refused_too_big` passt nicht in den Umschlag, `refused_reserve` weicht der
 * eigenen Meldung des Kindes (1885k — nur Sorten von draußen), und
 * `refused_not_stored` heißt seit 1885k wirklich „liegt nirgends" statt bloß
 * „nicht im Schlüssel-Speicher" (das Nachhol-Brett zählt jetzt als abgelegt).
 *
 * DIE DREI AUS 1989f sind die einzige Stelle, an der ein Mensch den sonst
 * unsichtbaren Zustand sehen kann: eine Meldung, die JEDES bekannte
 * Verwalter-Gerät quittiert hat und die trotzdem liegen bleibt, weil noch ein
 * Gerät des Verwalters fehlt. Sie schickt nichts und weckt niemanden, sie steht
 * in keiner Oberfläche (**P9**: die Warteschlange sagt einem Menschen etwas über
 * einen ANDEREN), also gäbe es ohne diese Zeilen nur Stille neben einer Liste,
 * die wächst (**P14**). `held_no_account_size` heißt: kein Verwalter-Gerät hat
 * unterschrieben gesagt, wie groß sein Konto ist — das kann nur der Verwalter
 * an seinem Gerät auflösen. `held_devices_missing` heißt: wir kennen weniger
 * Geräte, als er genannt hat — das löst sich, sobald seine Geräte-Liste hier
 * ankommt. `ack_without_size` heißt: ein Gerät, das die Zahl schon einmal
 * genannt hat, hat eine Quittung ohne sie geschickt; unterwegs ist etwas
 * herausgeschnitten worden, und die Quittung zählt nicht.
 */
export function logGuardianOut(kind: string, ergebnis: string, detail?: string): void {
  logDiag("guardian", `child→guardian ${kind}`, detail ? `${ergebnis} · ${detail}` : ergebnis);
}

/**
 * Verwalter-Seite. `ergebnis` ist ebenso kurz — `arrived`, `not_for_me`,
 * `unsealed`, `filed`, `dropped_not_my_child`, `acked`.
 */
export function logGuardianIn(kind: string, ergebnis: string, detail?: string): void {
  logDiag("guardian", `guardian←child ${kind}`, detail ? `${ergebnis} · ${detail}` : ergebnis);
}


/**
 * The kind of an ANSWER — the `type` of the held delivery package
 * (`child_group_join_approved`, `child_settings_update`, …), or `?` when none
 * stood there. Deliberately the type and never the delivery key: the key
 * carries an identifier, the type carries nothing but the sort.
 */
export function deliveryKind(message: unknown): string {
  const t = (message && typeof message === "object" ? (message as Record<string, unknown>).type : null);
  return typeof t === "string" && t ? t : "?";
}

/**
 * Guardian side of the ANSWER — what his yes did on his own device. `result` is
 * a short, technical word:
 *
 *  - holding:   `queued`, `queued_on_shelf`, `refused_not_stored`
 *  - going out: `handed_to_relay`, `sent_over_own_link`, `not_sent_no_link`,
 *               `resent`, `timed_resend_paused` (3435b: the last timed round
 *               before the child device answers again — still held),
 *               `pull_resend_held` (3536g: a pull came inside the package's
 *               growing gap — still held, sent on a later pull or tick)
 *  - ending:    `acked`, `ack_unsigned`, `ack_foreign_key`, `ack_bad_signature`,
 *               `ack_replay`, `ack_unknown`, `stale_dropped`, `stale_resend_marked`,
 *               `superseded`, `given_up`, `retired_dropped` (3791: a held calendar
 *               yes or revoke — the in-app subscription is gone)
 *
 * The three holding words say DIFFERENT things, and that is the point — the
 * lesson of 1885k on the other side of the bridge: `queued_on_shelf` means the
 * key store refused it and the catch-up shelf caught it, so the yes IS waiting
 * and will be delivered. Only `refused_not_stored` means it lies nowhere. A
 * probe that says the opposite is worse than none (**P14**).
 *
 * `devices` is a COUNT: for how many of this child's devices the same yes is
 * held right now. It answers the question a guardian cannot otherwise ask —
 * „did my yes go to the device my child is actually using?" — and names nobody.
 */
export function logGuardianAnswerOut(kind: string, result: string, devices?: number): void {
  logDiag("guardian", `guardian→child ${kind}`, typeof devices === "number" ? `${result} · devices=${devices}` : result);
}

/**
 * Child side of the ANSWER — at which bolt the guardian's yes stopped, or that
 * it went through. `result` is one of the exits, in the order they stand in the
 * handler:
 *
 *   `no_identity`, `self_determined`, `no_subject`, `not_for_me`, `unsigned`,
 *   `not_my_guardian`, `guardian_not_confirmed`, `no_guardian_key`,
 *   `bad_signature`, `replay`, `not_stored`
 *
 * and then what became of it: `no_held_invitation`, `apply_null`, `applied`,
 * `acked`, `not_acked`. `retired` (3791) is the calendar yes or revoke of an
 * older guardian app: never taken, only acked. A setting's `apply_null` names its cause behind it
 * where there is one: `unopened`, or `store_full` / `store_blocked` (3471: the
 * key store refused a write while it was applied — kept, delivered again).
 *
 * Every one of these was a `console.warn` or nothing at all, and the production
 * build drops `console.*` from the app source (`vite.config.ts`, `esbuild.drop`
 * hangs on `command === 'build'`). So on the device a person actually holds,
 * these eleven exits left NO trace whatsoever — that is why the same sentence
 * („I confirmed and nothing happened") could be reported twice without anybody
 * being able to say which bolt it was.
 *
 * `no_subject` is the one word that stands for several fields, because the
 * handlers differ there and the sort is what matters, not the field: no group
 * for a group yes, no space and no founder for a house yes, no wish and no
 * digest for a create yes, no contact for a contact yes.
 */
export function logGuardianAnswerIn(kind: string, result: string, detail?: string): void {
  logDiag("guardian", `child←guardian ${kind}`, detail ? `${result} · ${detail}` : result);
}
