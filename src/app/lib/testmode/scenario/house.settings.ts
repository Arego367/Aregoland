import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import i18n from '@/i18n/i18n';
import { getTransferPriority } from '@/app/lib/transfer-gate';
import { getRoomFloatingSettings } from '@/app/lib/menschen-rooms';
import { getHelperConfig } from '@/app/lib/space-helper';
import { hausDeviceId } from '@/app/lib/identities/haus-identity';
import { whenCards } from '@/app/lib/core/app-core';
import { loadSpaces, memberHasDevice } from '@/app/lib/spaces-domain';

/**
 * 4950i (cards 2.4.33, 2.4.24, 2.4.22): Einstellungen › Haus as read on this
 * device — since 4950f a list of houses, each opening its own page. Nothing is
 * set, so a real device keeps its own choices. `list`: every house this device
 * is a member of has its two switches of the house page („In der Menschen-
 * Liste zeigen", „Anruf-Knöpfe in der Menschen-Liste verbergen"); `notif`: each
 * house's notification mode is one of the three pills Alle · Nur Erwähnungen ·
 * Stumm (2.4.24); `helper`: the network helper reads two switches per house
 * (2.4.22); `transfer`: „Anhänge und Bilder" under „Übertragen" reads one of its
 * three pills; `words`: the group heads and renamed rows have their text, and
 * the dropped explanations are gone.
 */
export default scenarioOf({
  id: 'house.settings',
  texts: {
    title: 'Haus-Einstellungen lesen',
    steps: {
      list: 'Häuser und ihre Schalter',
      notif: 'Benachrichtigungen je Haus',
      helper: 'Netzwerk-Helfer',
      transfer: 'Anhänge und Bilder',
      words: 'Texte der Gruppen',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity()?.deviceId ?? '';
    const mine = loadSpaces().filter((s) => s.members?.some((m) => memberHasDevice(m, hausDeviceId(s.id) ?? me)));
    await ctx.step('list', async () => {
      for (const s of mine) {
        const f = getRoomFloatingSettings(s.id);
        if (typeof f.showInMenschen !== 'boolean') throw new Error(`„In der Menschen-Liste zeigen“ liest in ${s.name} keinen Schalter`);
        if (typeof f.hideCallButtons !== 'boolean') throw new Error(`„Anruf-Knöpfe … verbergen“ liest in ${s.name} keinen Schalter`);
      }
    });
    await ctx.step('notif', async () => {
      for (const s of mine) {
        const mode = getRoomFloatingSettings(s.id).notifications;
        if (!['all', 'mentions', 'muted'].includes(mode)) throw new Error(`Benachrichtigungen in ${s.name} lesen ${String(mode)}, keine der drei Pillen`);
      }
    });
    await ctx.step('helper', async () => {
      for (const s of mine) {
        const h = getHelperConfig(s.id);
        if (typeof h.enabled !== 'boolean' || typeof h.mobileData !== 'boolean') throw new Error(`Netzwerk-Helfer in ${s.name} liest keine zwei Schalter`);
      }
    });
    await ctx.step('transfer', async () => {
      const p = getTransferPriority('community');
      if (!['sofort', 'normal', 'hintergrund'].includes(p)) throw new Error(`„Anhänge und Bilder“ liest ${p}`);
    });
    await ctx.step('words', async () => {
      for (const key of [
        'hausSettings.groupAllHouses', 'hausSettings.groupHouses', 'hausSettings.groupTransfer', 'hausSettings.transferRow',
        'spaces.menschenShowInList', 'spaces.menschenNotifications', 'spaces.menschenHideCalls', 'spaces.networkHelperActive',
      ]) {
        // 5093: t() never hands back the raw key — a missing text comes back
        // humanized („Intro"), so only exists() can tell missing from present.
        if (!i18n.exists(key) || !i18n.t(key)) throw new Error(`no text for ${key}`);
      }
      for (const key of ['hausSettings.intro', 'spaces.menschenShowInListDesc', 'spaces.networkHelperProfileHint', 'spaces.rewards.starsHint']) {
        if (i18n.exists(key)) throw new Error(`the dropped text ${key} is back`);
      }
    });
  },
});
