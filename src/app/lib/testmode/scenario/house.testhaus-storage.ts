import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { TESTHAUS_FOUNDER_ROLE } from '@/app/lib/testmode/roles-api';
import { readNodeStorage, saveNodeStorage, type NodeStorage } from '@/app/lib/node-storage';
import NodeStoragePage from '@/app/components/spaces/NodeStoragePage';
import { houseLineNode, houseLineOpen } from '@/app/lib/house-line';
import i18n from '@/i18n/i18n';
import { memberHasDevice } from '@/app/lib/spaces-domain';
import { newNonce } from '@/app/lib/testmode/peer';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { testhausInput, testhausDiag, testhausLine } from '@/app/lib/testmode/scenario-shared';

/**
 * 5527al (card 6.73 „The house storage from the app", checklist P366): the
 * standing Testhaus' main node answers its storage over the house line
 * (`node-storage.ts` ↔ `daemon/node-storage-settings.js`) — on the founder
 * (edge-laptop) it is read, a wrong access key is refused and the store
 * stays as it was; on a member without admin the node says `not_allowed` and
 * the node list (with „Haus-Speicher") is not shown. Never breaks the standing
 * house (6525): the wrong key is refused before anything is written, and
 * `kept` puts the key back whatever happened.
 *  - `read` (founder): address https, the bucket, an access key, a secret set;
 *  - `page` (founder, 5527bf): the real page „Haus-Speicher" drawn off-screen —
 *    its card, the values, the empty secret with its kept hint, no info box,
 *    the help link; a wrong access key + „Speichern" shows the refusal line
 *    and the page stays; the right key back + „Speichern" closes the page;
 *  - `refused` (founder): a set with a wrong access key answers `unreachable`;
 *  - `kept` (founder): the store reads as before (put back and red if not);
 *  - `member` (a member that is neither founder nor admin): `not_allowed`.
 */
const TESTHAUS_STORAGE_STEPS = ['read', 'page', 'refused', 'kept', 'member'] as const;

export default scenarioOf({
  id: 'house.testhaus-storage',
  timeoutMs: 240_000,
  async run(outer) {
    const th = await testhausInput(outer, 'house.testhaus-storage', TESTHAUS_STORAGE_STEPS);
    if (!th) return;
    const { identity } = getTestBridge();
    const spaceId = th.sp.id;
    const role = (th.sp.members ?? []).find((m) => memberHasDevice(m, identity.deviceId))?.role ?? 'guest';
    const isFounder = outer.role === TESTHAUS_FOUNDER_ROLE;
    const lineNode = async (): Promise<string> => {
      if (!houseLineOpen(spaceId)) await testhausLine(spaceId, outer.signal);
      const node = houseLineNode(spaceId);
      if (!node) throw new Error('the house line names no node');
      return node;
    };
    const named = (e: unknown) => (typeof e === 'string' ? e : e instanceof Error ? e.message : String(e));
    if (!isFounder) {
      for (const n of ['read', 'page', 'refused', 'kept']) th.ctx.skip(n, `only the founder (${TESTHAUS_FOUNDER_ROLE}) sets the storage`);
      if (role === 'founder' || role === 'admin') { th.ctx.skip('member', `this device is ${role} of the Testhaus — it may see the storage`); return; }
      await th.ctx.step('member', async () => {
        const node = await lineNode();
        try {
          await readNodeStorage(spaceId, node);
        } catch (e) {
          if (named(e) === 'not_allowed') return;
          throw new Error(`the node answered ${named(e)}, not not_allowed`);
        }
        throw new Error('the node gave its storage to a member without admin');
      });
      return;
    }
    th.ctx.skip('member', 'the founder sees the storage');
    let node = '';
    const before = await th.ctx.step('read', async () => {
      node = await lineNode();
      const st = await readNodeStorage(spaceId, node).catch((e) => { throw new Error(`no answer from the node (${named(e)})`); });
      if (!st.endpoint.startsWith('https://')) throw new Error(`storage address reads „${st.endpoint}"`);
      if (!st.bucket) throw new Error('no bucket');
      if (!st.accessKey) throw new Error('no access key');
      if (!st.secretSet) throw new Error('no secret set');
      testhausDiag(`testhaus-storage:read bucket-${st.bucket}${st.moveFailed ? ' move-failed' : ''}`, spaceId);
      return st;
    });
    try {
      await th.ctx.step('page', async () => {
        const { host, root, done } = probeRoot(outer.signal, 'position:fixed;left:-10000px;top:0;width:360px;visibility:hidden');
        let closed = 0;
        const tick = () => new Promise<void>((r) => setTimeout(r, 50));
        const text = () => host.textContent ?? '';
        const until = async (what: string, ok: () => boolean, ms: number) => {
          const end = Date.now() + ms;
          while (!ok()) {
            if (Date.now() > end) throw new Error(`${what} (${ms / 1000} s); page reads: ${text().slice(0, 300)}`);
            if (outer.signal.aborted) throw new Error('aborted');
            await tick();
          }
        };
        const field = (label: string): HTMLInputElement => {
          const l = Array.from(host.querySelectorAll('label')).find((x) => (x.textContent ?? '').trim().startsWith(label));
          const input = l?.htmlFor ? host.querySelector<HTMLInputElement>(`#${CSS.escape(l.htmlFor)}`) : null;
          if (!input) throw new Error(`no field „${label}"`);
          return input;
        };
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        const type = (input: HTMLInputElement, v: string) => flushSync(() => { setValue?.call(input, v); input.dispatchEvent(new Event('input', { bubbles: true })); });
        const saveButton = () => Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) => (b.textContent ?? '').trim() === i18n.t('common.save'));
        try {
          flushSync(() => root.render(createElement(NodeStoragePage, {
            spaceId, nodeId: node, label: 'Testknoten',
            header: () => null, onBack: () => { closed++; }, onOpenHelp: () => {},
          })));
          const card = i18n.t('spaces.nodeStorageCard', { label: 'Testknoten' });
          await until(`the card „${card}" did not show`, () => text().includes(card), 20_000);
          const endpoint = field(i18n.t('spaces.nodeStorageEndpoint'));
          const bucket = field(i18n.t('spaces.nodeStorageBucket'));
          const access = field(i18n.t('spaces.nodeStorageAccessKey'));
          const secret = field(i18n.t('spaces.nodeStorageSecretKey'));
          field(i18n.t('spaces.nodeStorageRegion'));
          if (endpoint.value !== before.endpoint) throw new Error(`„${i18n.t('spaces.nodeStorageEndpoint')}" reads „${endpoint.value}"`);
          if (bucket.value !== before.bucket) throw new Error(`„${i18n.t('spaces.nodeStorageBucket')}" reads „${bucket.value}"`);
          if (access.value !== before.accessKey) throw new Error(`„${i18n.t('spaces.nodeStorageAccessKey')}" is not the node's key`);
          if (secret.value !== '') throw new Error('the secret field is not empty');
          if (secret.placeholder !== i18n.t('spaces.nodeStorageSecretKept')) throw new Error(`the secret field says „${secret.placeholder}"`);
          if (text().includes(i18n.t('spaces.nodeStorageMoving'))) throw new Error('the info box stands although nothing moves');
          if (!text().includes(i18n.t('spaces.nodeStorageHelp'))) throw new Error(`no „${i18n.t('spaces.nodeStorageHelp')}"`);
          type(access, `PRUEFFALSCH${newNonce().slice(0, 8).toUpperCase()}`);
          await tick();
          const b1 = saveButton();
          if (!b1 || b1.disabled) throw new Error(`„${i18n.t('common.save')}" is not tappable`);
          flushSync(() => b1.click());
          const refusal = i18n.t('spaces.nodeStorageUnreachable');
          await until(`no line „${refusal}" after a wrong key`, () => text().includes(refusal), 60_000);
          if (closed) throw new Error('the page closed after a wrong key');
          // The node strips a trailing „/" — saving such an address back would count as a new storage and move.
          if (/\/$/.test(before.endpoint)) throw new Error('the node\'s address ends with „/" — the right key is not saved back from the page (kept restores)');
          type(access, before.accessKey);
          await until(`„${i18n.t('common.save')}" did not come back`, () => !!saveButton() && !saveButton()!.disabled, 10_000);
          flushSync(() => saveButton()!.click());
          await until('the page did not close after the right key', () => closed > 0, 60_000);
          testhausDiag('testhaus-storage:page ok', spaceId);
        } finally {
          done();
        }
      });
      await th.ctx.step('refused', async () => {
        const wrong = `PRUEFFALSCH${newNonce().slice(0, 8).toUpperCase()}`;
        try {
          await saveNodeStorage(spaceId, node, { endpoint: before.endpoint, bucket: before.bucket, accessKey: wrong, secretKey: '', region: before.region });
        } catch (e) {
          if (named(e) === 'unreachable') return;
          throw new Error(`a wrong access key answered ${named(e)}, not unreachable`);
        }
        throw new Error('the node took a wrong access key');
      });
    } finally {
      await th.ctx.step('kept', async () => {
        let now: NodeStorage | null = null;
        for (let i = 0; i < 3 && !now; i++) {
          now = await lineNode().then((n) => readNodeStorage(spaceId, n)).catch(() => null);
        }
        if (now && now.accessKey === before.accessKey && now.bucket === before.bucket && now.endpoint === before.endpoint) return;
        await saveNodeStorage(spaceId, await lineNode(), { endpoint: before.endpoint, bucket: before.bucket, accessKey: before.accessKey, secretKey: '', region: before.region })
          .catch((e) => { throw new Error(`the store changed and could not be put back (${named(e)})`); });
        testhausDiag('testhaus-storage:put-back', spaceId);
        throw new Error(now ? `the store changed (access key ${now.accessKey === before.accessKey ? 'same' : 'other'}) — put back` : 'the node did not answer after the set — the old store was set again');
      });
    }
  },
});
