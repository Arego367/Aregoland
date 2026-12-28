import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import type { ModuleGearId } from '@/app/components/AppHeader';

/**
 * 4953 (card 0.1.1 exception 8, 0.1.106 → 14.2): the module gears. Renders the
 * header off-screen in this device's bundle once per module and reads it: one
 * gear named „Kreis einstellen", „Haus einstellen", „Welt einstellen",
 * „Wolke einstellen", „Kochen einstellen", with its symbol, standing right
 * before the profile picture, and a tap reaches the module's settings; a
 * header without it has no gear. Then Kochen itself: its one gear stands in
 * the header, none in the bar under it. Pure: nothing of the person's is
 * written.
 */
export default scenarioOf({
  id: 'connection.module-gear',
  timeoutMs: 10_000,
  async run(ctx) {
    const { default: AppHeader } = await import('@/app/components/AppHeader');
    const names: Record<ModuleGearId, string> = {
      kreis: 'Kreis einstellen', spaces: 'Haus einstellen', world: 'Welt einstellen', cloud: 'Wolke einstellen', cooking: 'Kochen einstellen',
    };
    const offScreen = () => {
      const { host: probe, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:390px;visibility:hidden');
      return { probe, root, done };
    };
    const nav = { onOpenProfile: () => {}, onOpenQRCode: () => {}, onOpenSettings: () => {} };
    await ctx.step('gears', async () => {
      for (const module of Object.keys(names) as ModuleGearId[]) {
        const { probe, root, done } = offScreen();
        try {
          let opened = 0;
          flushSync(() => root.render(createElement(AppHeader, {
            title: 'Prüfkopf', onBack: () => {}, ...nav, moduleGear: { module, onSettings: () => { opened += 1; } },
          })));
          const gears = [...probe.querySelectorAll('[data-module-gear]')];
          if (gears.length !== 1) throw new Error(`${module}: ${gears.length} Zahnräder im Kopf statt einem`);
          const gear = gears[0] as HTMLButtonElement;
          if (gear.getAttribute('aria-label') !== names[module]) throw new Error(`${module}: das Zahnrad heißt „${gear.getAttribute('aria-label')}" statt „${names[module]}"`);
          if (!gear.querySelector('svg')) throw new Error(`${module}: das Zahnrad hat kein Symbol`);
          const avatar = probe.querySelector('[data-app-menu="header"]');
          if (!avatar) throw new Error(`${module}: kein Profilbild im Kopf`);
          const buttons = [...probe.querySelectorAll('button')];
          const before = buttons[buttons.indexOf(avatar.closest('button') ?? (avatar as HTMLButtonElement)) - 1];
          if (before !== gear) throw new Error(`${module}: das Zahnrad steht nicht direkt vor dem Profilbild`);
          gear.click();
          if (opened !== 1) throw new Error(`${module}: ein Tipp auf das Zahnrad öffnet die Einstellungen nicht`);
        } finally { done(); }
      }
    });
    await ctx.step('none', async () => {
      const { probe, root, done } = offScreen();
      try {
        flushSync(() => root.render(createElement(AppHeader, { title: 'Prüfkopf', onBack: () => {}, ...nav })));
        if (probe.querySelector('[data-module-gear]')) throw new Error('ein Kopf ohne Zahnrad zeigt doch eins');
      } finally { done(); }
    });
    await ctx.step('cooking', async () => {
      // Kochen reads card 14 on mount; it lives in the cards module (5231).
      await whenCards();
      const { default: CookingScreen } = await import('@/app/components/CookingScreen');
      const { probe, root, done } = offScreen();
      probe.style.height = '800px';
      try {
        flushSync(() => root.render(createElement(CookingScreen, { onBack: () => {}, ...nav })));
        await new Promise((r) => setTimeout(r, 50));
        const gears = [...probe.querySelectorAll('button')].filter((b) => b.getAttribute('aria-label') === names.cooking);
        if (gears.length !== 1) throw new Error(`Kochen zeigt ${gears.length} Zahnräder statt einem`);
        if (!gears[0].closest('header')) throw new Error('das Zahnrad von Kochen steht nicht im Kopf');
        if (!probe.querySelector('header [data-module-gear="cooking"]')) throw new Error('der Kopf von Kochen trägt sein Zahnrad nicht');
      } finally { done(); }
    });
  },
});
