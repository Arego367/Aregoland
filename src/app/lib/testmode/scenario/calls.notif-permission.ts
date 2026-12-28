import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getShellInfo, nativeNotificationPermissionState } from '@/app/lib/native/bridge';
import { notifCapability, refreshShellNotifPermission } from '@/app/lib/notif-capability';

/**
 * 3547 (card 2 2.4.9): on a phone the notification permission is the shell's
 * own — without it nothing shows, not even a ringing call (3509AR). Reads it
 * without asking (the dialog is the person's tap, P161), checks that the
 * notification page would say the same, and is red while it is missing, so a
 * silent test phone names why. In the browser nothing to check; a shell from
 * before 3547 lacks the command: green.
 */
export default scenarioOf({
  id: 'calls.notif-permission',
  timeoutMs: 15_000,
  async run(ctx) {
    if (!getShellInfo()) return;
    const state = await ctx.step('state', () => nativeNotificationPermissionState());
    if (state === null) return;
    await ctx.step('notice', async () => {
      await refreshShellNotifPermission();
      const reason = notifCapability().reason;
      const want = state === 'granted' ? 'ok' : state === 'denied' ? 'permission-denied' : 'permission-default';
      if (reason !== want) throw new Error(`Hülle meldet ${state}, die Benachrichtigungs-Seite sagt ${reason}`);
    });
    await ctx.step('allowed', async () => {
      if (state !== 'granted') throw new Error(`Benachrichtigungen auf diesem Handy nicht erlaubt (${state}) — Anrufe klingeln hier nicht`);
    });
  },
});
