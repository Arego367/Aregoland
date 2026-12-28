import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { askUntilAnswered } from '@/app/lib/account-truth';
import { loadFskLevel } from '@/app/lib/child-lock';
import { setOwnFskLevel } from '@/app/lib/fsk-actions';
import { FSK_LEVELS, fskLevelAllowed, isOnboardingDone, loadFsk } from '@/app/auth/fsk';
import { ownAccountKnown } from '@/app/lib/testmode/scenario-shared';

/**
 * 2955iu (card 2.4.13): the level this device shows is the one the server
 * keeps (`/whoami` with the owner's proof), and choosing the same level again
 * through the signed `POST /fsk/self-set` is taken and changes nothing. 5022 +
 * 5685: the own choice is 12, 14, 16, 18, 21 (step `levels`, rules only); the
 * start 0 and a guardian's 6 are no own choice, so the app refuses them before
 * it asks.
 * 2.4.13a: a device in the app went through the doors — the marker is set (or
 * it is an older account, verified before the marker existed, 1056m), and the
 * level step offers exactly these levels.
 */
export default scenarioOf({
  id: 'connection.fsk-level',
  texts: {
    title: 'FSK-Stufe wie beim Server',
    steps: {
      server: 'Stufe beim Server lesen',
      device: 'Gerät zeigt dieselbe Stufe',
      onboarding: 'Eingang durchlaufen',
      levels: 'Stufen 0, 12, 14, 16, 18, 21',
      choose: 'Dieselbe Stufe wählen',
      kept: 'Stufe bleibt',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const level = await ctx.step('server', async () => {
      const t = await ownAccountKnown(identity);
      return t.fsk;
    });
    await ctx.step('device', async () => {
      const shown = loadFskLevel();
      if (shown !== level) throw new Error(`das Gerät zeigt Stufe ${shown}, der Server führt ${level}`);
    });
    await ctx.step('onboarding', async () => {
      if (!isOnboardingDone() && loadFsk()?.verified !== true) throw new Error('the device is in the app, but the doors are not marked as passed');
    });
    await ctx.step('levels', async () => {
      const want = [12, 14, 16, 18, 21];
      if (JSON.stringify(FSK_LEVELS) !== JSON.stringify(want)) throw new Error(`the choice offers ${FSK_LEVELS.join(', ')}, not ${want.join(', ')}`);
      // 14 reads as 12 and 21 as 18 against a house's set (the core's rule).
      if (!fskLevelAllowed([0, 6, 12], 14)) throw new Error('a 14 is kept out of a house open to 12');
      if (fskLevelAllowed([16, 18], 14)) throw new Error('a 14 is let into a house from 16');
      if (!fskLevelAllowed([18], 21)) throw new Error('a 21 is kept out of a house for 18');
    });
    await ctx.step('choose', async () => {
      if (!(FSK_LEVELS as number[]).includes(level)) {
        // The start 0 (5685) or a guardian's 6 (5022): no own choice — refused here, nothing is sent.
        const r = await setOwnFskLevel(identity, level);
        if (r.ok || r.errorCode !== 'fsk_level_invalid') throw new Error(`level ${level} was offered as an own choice (${r.ok ? 'ok' : r.errorCode})`);
        return;
      }
      // 3599: a phone's short network gap is no refusal — the same level again
      // changes nothing, so it is asked once more, as the reads above are.
      const r = (await askUntilAnswered(async () => {
        const answer = await setOwnFskLevel(identity, level);
        return answer.errorCode === 'offline' ? null : answer;
      }, [1500, 4000])) ?? { ok: false, errorCode: 'offline' };
      if (!r.ok && r.errorCode !== 'guardian_sets_fsk') throw new Error(`die Wahl derselben Stufe wurde abgelehnt (${r.errorCode})`);
    });
    await ctx.step('kept', async () => {
      const t = await ownAccountKnown(identity);
      if (t.fsk !== level) throw new Error(`die Stufe ging von ${level} auf ${t.fsk}`);
    });
  },
});
