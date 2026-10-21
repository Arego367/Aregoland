/**
 * Delivery-rule vectors: what `DELIVERY_RULES` (`src/app/lib/delivery-pipeline.ts`,
 * card 0.56/0.57) decides for every kind. The core's door must give the same
 * answers. The rows are written without their `why` sentences — those are the
 * documentation of a decision, not the decision, and a reworded sentence must
 * not invalidate the vectors.
 */
import {
  DELIVERY_RULES, clearedByFor, deliveryTargetsFor, deliveryWakeChannels, deliveryWakeFor, knownKind,
  longestDeadlineMs, missingTriesUntil, quietAfterFor, receiptIdToward, travellingKind, triesUntilFor,
  tryingEnded, waitsForReceipt, type DeliveryKind,
} from '../../../src/app/lib/delivery-pipeline';
import { FIXED_NOW, installEnv } from './env';

function withoutWhy(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutWhy);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([k]) => k !== 'why').map(([k, v]) => [k, withoutWhy(v)]));
  }
  return value;
}

function decide() {
  const kinds = (Object.keys(DELIVERY_RULES) as DeliveryKind[]).sort();
  const from = FIXED_NOW;
  const req = { fromDeviceId: 'AL-SENDER-0001', anchors: ['AL-PEER-0002', 'AL-PEER-0003', 'AL-SENDER-0001'] };
  return {
    kinds: kinds.map((kind) => {
      const rule = DELIVERY_RULES[kind];
      const targetsSimple = rule.targets.how === 'anchor-only' || rule.targets.how === 'server-relay';
      return {
        kind,
        rule: withoutWhy(rule),
        clearedBy: { acknowledges: clearedByFor(kind, true), notAcknowledges: clearedByFor(kind, false) },
        receiptIdToward: {
          acknowledges: receiptIdToward(kind, 'ack-0001', true),
          notAcknowledges: receiptIdToward(kind, 'ack-0001', false),
          noAckId: receiptIdToward(kind, null, true),
        },
        waitsForReceipt: waitsForReceipt(kind),
        travellingKind: { acknowledges: travellingKind(kind, true), notAcknowledges: travellingKind(kind, false) },
        triesUntil: { from, until: triesUntilFor(kind, from) },
        missingTriesUntil: { now: from, given: null, result: missingTriesUntil(kind, null, from), givenSet: missingTriesUntil(kind, from + 1, from) },
        quietAfter: quietAfterFor(kind),
        wake: {
          send: deliveryWakeFor(kind), revoke: deliveryWakeFor(kind, { revoke: true }),
          channelsSend: deliveryWakeChannels(kind), channelsRevoke: deliveryWakeChannels(kind, { revoke: true }),
        },
        // Targets that need the contact book (anchor-fanout, person-devices) depend on state the
        // vector cannot carry; for the two stateless forms the full answer is written.
        targets: targetsSimple ? { request: req, result: deliveryTargetsFor(kind, req) } : null,
      };
    }),
    knownKind: ['message', 'no-such-kind', '', '__proto__', 'constructor'].map((k) => ({ input: k, result: knownKind(k) })),
    tryingEnded: [
      { triesUntil: from, now: from - 1 }, { triesUntil: from, now: from }, { triesUntil: null, now: from },
    ].map((c) => ({ ...c, result: tryingEnded(c.triesUntil, c.now) })),
    longestDeadlineMs: longestDeadlineMs(),
  };
}

export async function build() {
  const env = installEnv('delivery');
  try {
    return { format: 'delivery-rules', sources: ['src/app/lib/delivery-pipeline.ts'], ...decide() };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const kinds = Object.keys(DELIVERY_RULES).sort();
  const written = doc.kinds.map((k) => k.kind);
  return JSON.stringify(kinds) === JSON.stringify(written) ? [] : ['delivery-rules: the vector kinds are not the kinds of DELIVERY_RULES'];
}
