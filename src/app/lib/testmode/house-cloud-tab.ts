/**
 * 7106e (card 10 10.7): the „Wolke" tab of a house off-screen, drawn with the
 * rights the person's role gives there, as SpacesScreen draws it. So a check
 * asks what is really offered: the role and the room's tick together. Asking
 * the tick alone passed on a guest, whom the tab offers nothing.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import type { getSigningKey } from '@/app/auth/identity';
import { houseCloudRights } from '@/app/lib/house-cloud-rights';
import { loadSpaces, memberHasDevice } from '@/app/lib/spaces-domain';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const SCREEN = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;overflow:auto';
const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;

/** This person's first role in the house as this device holds it. */
export function houseRole(spaceId: string, deviceId: string): string {
  return loadSpaces().find((s) => s.id === spaceId)?.members.find((m) => memberHasDevice(m, deviceId))?.role ?? 'guest';
}

export interface CloudTab { host: HTMLElement; signal: AbortSignal; draw(): void; done(): void }

/** `draw` takes over a changed role. */
export async function openCloudTab(signal: AbortSignal, a: { spaceId: string; deviceId: string; key: ReturnType<typeof getSigningKey> }): Promise<CloudTab> {
  const { default: SpaceCloudTab } = await import('@/app/components/SpaceCloudTab');
  const { host, root, done } = probeRoot(signal, SCREEN);
  const draw = () => flushSync(() => root.render(createElement(SpaceCloudTab, {
    spaceId: a.spaceId, spaceName: 'Testlauf', actorDeviceId: a.deviceId, signingKey: a.key, ...houseCloudRights(houseRole(a.spaceId, a.deviceId)),
  })));
  draw();
  return { host, signal, draw, done };
}

const named = (at: ParentNode, words: string) => [...at.querySelectorAll('button')].find((b) => b.textContent?.trim() === words || b.getAttribute('aria-label') === words);

/** What the open folder offers: „+" and the words of this file's menu (none = no menu); `null` while the file is not there. */
export async function offeredFor(tab: CloudTab, file: string): Promise<{ plus: boolean; menu: string[] } | null> {
  if (!named(tab.host, t('spaceCloud.downloadFile', { name: file }))) return null;
  const plus = !!named(tab.host, t('spaceCloud.newEntry'));
  const dots = named(tab.host, t('spaceCloud.entryMenu', { name: file }));
  if (!dots) return { plus, menu: [] };
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const soon = async (look: () => boolean) => { for (const end = Date.now() + 5_000; !look() && Date.now() < end;) await new Promise((r) => setTimeout(r, 50)); return look(); };
  dots.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', button: 0 }));
  dots.click();
  if (!(await soon(() => items().length > 0))) throw new Error(`das Menü von „${file}" geht nicht auf`);
  const menu = items().map((m) => m.textContent?.trim() ?? '');
  items()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  if (!(await soon(() => items().length === 0))) throw new Error(`das Menü von „${file}" geht nicht zu`);
  return { plus, menu };
}

/** Opens a folder at the top of the tab, once it stands there. */
export function openFolder(tab: CloudTab, name: string): boolean {
  const at = named(tab.host, t('spaceCloud.openFolder', { name }));
  at?.click();
  return !!at;
}
