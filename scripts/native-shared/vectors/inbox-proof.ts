/**
 * The inbox bolt (1298/1301, 4454bh, card 0 part `delivery`): written by the
 * web's own `inbox-sender-proof.ts` — every message type the inbox handles
 * with the proof its sender needs, and the bolt's answer for every type and
 * every kind of proof against what the line attests (nothing, an attested
 * sender, an empty one, a server frame, a frame that only says so as a text),
 * plus types that are no texts and a type nobody handles.
 *
 * Left out on purpose: the names every JavaScript object carries by itself
 * (`toString`, `__proto__`, …) — the web's object table let them through the
 * bolt, the core refuses them (4454bh; `core/tests/attack_inbox_proof.rs`).
 * Since 4454bh the table and the bolt are the core's; the committed file is the
 * web's behaviour from before (`core/tests/vectors_inbox_proof.rs`).
 */
import { installEnv } from './env';

const CONTEXTS: Array<[string, unknown]> = [
  ['none', undefined], ['empty', {}], ['sender', { senderDeviceId: 'AC-XX-XX-XX-01' }], ['empty sender', { senderDeviceId: '' }],
  ['server frame', { serverFrame: true }], ['server frame as text', { serverFrame: 'true' }], ['both', { senderDeviceId: 'AC-XX-XX-XX-01', serverFrame: true }],
];
const KINDS = ['none', 'branch-verifies', 'local-anchor', 'attested', 'server-attested', 'never', 'open'];

export async function build() {
  const env = installEnv('inbox-proof-vectors-4454');
  try {
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const m = await import('../../../src/app/lib/inbox-sender-proof');
    const table = ((m as Record<string, unknown>).inboxSenderProof as (() => Record<string, { kind: string; step?: string }>) | undefined)?.() ?? (m as unknown as { INBOX_SENDER_PROOF: Record<string, { kind: string; step?: string }> }).INBOX_SENDER_PROOF;
    const rows = Object.entries(table).map(([t, e]) => [t, e.kind, e.step ?? null]);
    const admits: unknown[] = [];
    for (const type of [...Object.keys(table), 'irgendein_neuer_zweig_1301', 42, null, undefined]) {
      for (const [ctx, auth] of CONTEXTS) admits.push({ type: type === undefined ? '(undefined)' : type, ctx, ret: m.admitInboxMessage(type, auth as never) });
    }
    const byKind: unknown[] = [];
    for (const kind of [...KINDS, null]) {
      for (const [ctx, auth] of CONTEXTS) byKind.push({ kind, ctx, ret: m.admitByProof(kind === null ? undefined : { kind, why: 'Probe' } as never, auth as never) });
    }
    return { about: 'the inbox bolt (4454bh, card 0 part `delivery`)', contexts: CONTEXTS.map(([c, a]) => [c, a === undefined ? '(undefined)' : a]), rows, admits, byKind };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return doc.rows.length > 50 ? [] : ['inbox-proof: the table is nearly empty'];
}
