import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { decideNotif, type NotifCategory } from '@/app/lib/notif-gate';
import { loadNotifSettings } from '@/app/lib/notif-settings';
import { CHILD_ALLOWED_TRIGGERS, PUSH_TRIGGER_KEYS, loadPushTriggerSettings, pushTriggerShownText } from '@/app/lib/push-triggers';
import { effectiveChatPreviewLevel } from '@/app/lib/notif-content';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 4943m (card 2 2.4.12, 2.4.31): the switches of Einstellungen › Benachrichtigungen
 * as the gate reads them, on this device's own stored settings — the sound
 * plays only where the gate shows a normal notice with „Töne" on, and a muted
 * place never sounds; the task and list trigger switches are all there, a
 * child's own subset among them, and with the master off no task or list
 * notice shows; a trigger notice says only what the preview level allows.
 * Read only: nothing is set, nothing is posted, nothing leaves the device.
 */
const NOTIF_GATE_CATEGORIES: readonly NotifCategory[] = ['messages', 'calls', 'contact', 'calendar', 'task', 'list', 'files', 'moments', 'family', 'spaces', 'reminders'];

export default scenarioOf({
  id: 'connection.notif-switches',
  texts: {
    title: 'Benachrichtigungen: Töne und Aufgaben-Schalter',
    steps: {
      sound: 'Ton nur bei normaler Meldung mit „Töne“ an',
      switches: 'Aufgaben-Schalter vollständig, Haupt-Schalter sperrt',
      texts: 'Aufgaben-Meldung verrät nur, was die Vorschau erlaubt',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const settings = loadNotifSettings();
    await ctx.step('sound', async () => {
      for (const cat of NOTIF_GATE_CATEGORIES) {
        const d = decideNotif(cat);
        const want = d.enabled && d.dnd === 'normal' && settings.sounds;
        if (d.sound !== want) throw new Error(`${cat}: sound ${d.sound} with Töne ${settings.sounds ? 'on' : 'off'}, mode ${d.dnd}, ${d.enabled ? 'enabled' : 'off'}`);
        const muted = decideNotif(cat, { muted: true });
        if (muted.sound || (cat !== 'calls' && muted.show)) throw new Error(`${cat}: a muted place still ${muted.sound ? 'sounds' : 'shows'}`);
      }
    });
    await ctx.step('switches', async () => {
      const triggers = loadPushTriggerSettings() as unknown as Record<string, unknown>;
      for (const key of PUSH_TRIGGER_KEYS) {
        if (typeof triggers[key] !== 'boolean') throw new Error(`trigger ${key} reads ${String(triggers[key])}`);
      }
      const stray = CHILD_ALLOWED_TRIGGERS.filter((k) => !PUSH_TRIGGER_KEYS.includes(k));
      if (stray.length) throw new Error(`child triggers outside the list: ${stray.join(',')}`);
      for (const cat of ['task', 'list'] as const) {
        const d = decideNotif(cat);
        if (!settings.push && d.show) throw new Error(`master off, but a ${cat} notice shows`);
        if (!settings[cat] && d.show) throw new Error(`„${cat}" off, but a ${cat} notice shows`);
      }
    });
    await ctx.step('texts', async () => {
      const level = effectiveChatPreviewLevel();
      const title = `Testaufgabe ${newNonce()}`;
      const body = `Testlauf hat erledigt ${newNonce()}`;
      for (const key of PUSH_TRIGGER_KEYS) {
        const shown = pushTriggerShownText(key, { title, body }, (k) => i18n.t(k));
        if (level !== 'full' && shown.title.includes(title)) throw new Error(`${key}: the task title stands in the notice at level ${level}`);
        if (level === 'none' && shown.body.includes(body)) throw new Error(`${key}: who did what stands in the notice at level none`);
        if (level === 'full' && shown.title !== title) throw new Error(`${key}: level full drops the title`);
      }
    });
  },
});
