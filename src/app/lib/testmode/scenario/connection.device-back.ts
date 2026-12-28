import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { topOverlayForBack } from '@/app/components/ui/overlay';

/**
 * 3529: the Android device back follows the in-app back. The shell hands the
 * press to `window.__aregolandDeviceBack`; this runs that same router in this
 * device's bundle against a probe surface laid over everything: with a back
 * arrow it presses the arrow and keeps the press, without one it answers false
 * (the app leaves). The key press itself is the checklist's part.
 */
export default scenarioOf({
  id: 'connection.device-back',
  timeoutMs: 10_000,
  async run(ctx) {
    const router = await ctx.step('router', async () => {
      const fn = window.__aregolandDeviceBack;
      if (typeof fn !== 'function') throw new Error('window.__aregolandDeviceBack is not installed');
      return fn;
    });
    const probe = (withArrow: boolean) => {
      const surface = document.createElement('div');
      surface.className = 'inset-visible';
      surface.style.zIndex = '2147483000';
      let pressed = false;
      if (withArrow) {
        const arrow = document.createElement('button');
        arrow.setAttribute('data-device-back', '');
        arrow.textContent = '←';
        arrow.addEventListener('click', () => { pressed = true; });
        surface.appendChild(arrow);
      }
      document.body.appendChild(surface);
      try {
        return { answer: router(), pressed };
      } finally {
        surface.remove();
      }
    };
    // 5220: an open overlay layer (a dialog the device still shows) takes the
    // press before any surface — the probe would never be reached, and the
    // router would close that real dialog. Wait for it to go; if it stays, name it
    // and leave it open.
    const layerGone = async () => {
      const end = Date.now() + 6_000;
      for (;;) {
        const layer = topOverlayForBack();
        if (!layer) return;
        if (Date.now() > end || ctx.signal.aborted) {
          const c = layer.container;
          const name = c
            ? (c.getAttribute('aria-label') || c.getAttribute('data-screen') || c.getAttribute('role') || c.tagName.toLowerCase())
              + (c.textContent ? ` „${c.textContent.trim().slice(0, 60)}"` : '')
            : 'a layer without a box';
          throw new Error(`a dialog stayed open for 6 s, the router would press it instead of the probe: ${name}`);
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    };
    await ctx.step('arrow', async () => {
      await layerGone();
      const r = probe(true);
      if (!r.pressed) throw new Error('the router did not press the back arrow (is a dialog open?)');
      if (r.answer !== true) throw new Error(`the router pressed the arrow but answered ${String(r.answer)} — the app would leave`);
    });
    await ctx.step('leave', async () => {
      await layerGone();
      const r = probe(false);
      if (r.answer !== false) throw new Error(`a surface without a way back answered ${String(r.answer)} — the app would never leave`);
    });
  },
});
