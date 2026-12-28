import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { accentPaint, loadTheme } from '@/app/lib/theme';

/**
 * 3500 (card 0.1.2): the accent as this device paints it. applyTheme() must
 * have written the chosen hue's pair from `ACCENT_L`, and the pairs 0.1.2
 * fits are measured the way the screen paints them — 8-bit channels, the
 * soft tint composited over the ground and rounded again. A 1×1 canvas does
 * exactly that with the colours the webview resolves here, so this checks the
 * device's own engine in its current appearance and ground tint, not float
 * math: `text-accent` on `bg-accent-soft` over all three grounds, and
 * `accent-fg` on `bg-accent`, each at least 4.5.
 */
const ACCENT_GROUNDS = ['--background', '--surface', '--surface-2'] as const;

function paintedPixel(ctx2d: CanvasRenderingContext2D, layers: readonly string[]): [number, number, number] {
  ctx2d.clearRect(0, 0, 1, 1);
  for (const fill of layers) {
    ctx2d.fillStyle = fill;
    ctx2d.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = ctx2d.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

function contrastRatio(a: readonly number[], b: readonly number[]): number {
  const lum = (c: readonly number[]) => {
    const [r, g, bl] = c.map((v) => {
      const x = v / 255;
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export default scenarioOf({
  id: 'connection.accent-painted',
  texts: {
    title: 'Akzentfarbe gut lesbar',
    steps: {
      table: 'Helligkeit der Akzentfarbe gesetzt',
      paint: 'Akzentfarbe auf den drei Flächen malen',
      contrast: 'Kontrast mindestens 4,5',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await ctx.step('table', async () => {
      // 4319: a free accent carries the safe pair (`accentPaint`), a tone its own.
      const cfg = loadTheme();
      const accent = cfg.accentColor ?? cfg.accent;
      const root = getComputedStyle(document.documentElement);
      const light = Number(root.getPropertyValue('--accent-l-light'));
      const dark = Number(root.getPropertyValue('--accent-l-dark'));
      const want = accentPaint(cfg).l;
      if (light !== want.light || dark !== want.dark) {
        throw new Error(`${accent}: the page carries ${light} / ${dark}, accentPaint says ${want.light} / ${want.dark}`);
      }
    });
    const cells = await ctx.step('paint', async () => {
      const probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;left:-10px;top:0;width:1px;height:1px;visibility:hidden';
      document.body.appendChild(probe);
      try {
        const resolve = (role: string) => {
          probe.style.color = `var(${role})`;
          return getComputedStyle(probe).color;
        };
        const canvas = document.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        const ctx2d = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx2d) throw new Error('no 2d canvas on this device');
        const [text, soft, solid, onSolid] = ['--accent', '--accent-soft', '--accent', '--accent-fg'].map(resolve);
        const out = ACCENT_GROUNDS.map((ground) => {
          const g = resolve(ground);
          return { name: `text-accent on bg-accent-soft over ${ground.slice(2)}`, fg: paintedPixel(ctx2d, [g, text]), bg: paintedPixel(ctx2d, [g, soft]) };
        });
        out.push({ name: 'accent-fg on bg-accent', fg: paintedPixel(ctx2d, [onSolid]), bg: paintedPixel(ctx2d, [solid]) });
        return out;
      } finally {
        probe.remove();
      }
    });
    await ctx.step('contrast', async () => {
      const short = cells
        .map((c) => ({ ...c, ratio: contrastRatio(c.fg, c.bg) }))
        .filter((c) => c.ratio < 4.5)
        .map((c) => `${c.name} ${c.ratio.toFixed(2)} (rgb ${c.fg.join(',')} on ${c.bg.join(',')})`);
      if (short.length) throw new Error(`${loadTheme().accent} under 4.5: ${short.join('; ')}`);
    });
  },
});
