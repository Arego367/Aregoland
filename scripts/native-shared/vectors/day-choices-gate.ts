/**
 * The day-choices writer's stand-in for `share-consent.ts` and
 * `calendar-invitations.ts` (4460b): the calendar invite gate
 * (`calendar-invite-gate.ts`) asks three functions of them — whether a split
 * piece belongs to a taken-up series, the consent gate, whether a dropped
 * invitation goes to the guardian. Here each records what it was asked and
 * answers what the step gives (`__dayGate`). Only the writer
 * `day-choices.ts` loads it (through a resolve hook); the app never.
 */
type Gate = { calls: unknown[]; series: unknown; gate: unknown; guardian: unknown };
const rig = (): Gate => {
  const g = (globalThis as { __dayGate?: Gate }).__dayGate;
  if (!g) throw new Error('day-choices-gate: no writer');
  return g;
};

export function seriesInvitationOf(splitFrom: unknown, peerId: unknown): unknown {
  const g = rig();
  g.calls.push(['series', splitFrom === undefined ? '(undefined)' : splitFrom, peerId === undefined ? '(undefined)' : peerId]);
  return g.series;
}

export function gateIncomingShare(args: unknown): unknown {
  const g = rig();
  g.calls.push(['share', JSON.stringify(args, (_k, v) => (v === undefined ? '(undefined)' : v))]);
  return g.gate;
}

export function childInviteGoesToGuardian(kind: unknown, objectId: unknown): unknown {
  const g = rig();
  g.calls.push(['guardian', kind, objectId === undefined ? '(undefined)' : objectId]);
  return g.guardian;
}
