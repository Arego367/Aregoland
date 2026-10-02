/** EAA-Kontrastmessung am echten ChatScreen (765). Nur Dev-Server, nicht im Build. */
import { saveHistory } from '@/app/lib/chats';
import { mountChatForTest } from './chat-theme-roles.mount';
import { applyTheme, loadTheme } from '@/app/lib/theme';

/**
 * Farb-String → sRGB. Das Theme rechnet in oklch(); ein Regex auf Zahlen würde
 * dessen L/C/H als R/G/B missdeuten. Darum die Umrechnung dem Browser selbst
 * überlassen: auf ein 1×1-Canvas malen und das Pixel zurücklesen.
 */
function makeToRgb() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 1;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  return (color: string): [number, number, number, number] => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000';
    ctx.fillStyle = color; // ungültig → bleibt #000, fällt als Ausreisser auf
    ctx.globalCompositeOperation = 'copy';
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
}
const relLum = ([r, g, b]: number[]) => {
  const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const over = (fg: [number, number, number, number], bg: number[]) =>
  [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));

export async function measure(dark: boolean) {
  saveHistory('AC-TEST-1:AC-TEST-2', [
    { id: '1', text: 'Hallo, wie geht es dir?', sender: 'them', timestamp: '09:12', type: 'text', status: 'delivered' },
    { id: '2', text: 'Gut, danke!', sender: 'me', timestamp: '09:13', type: 'text', status: 'delivered', isEdited: true },
    { id: '5', text: '', sender: 'them', timestamp: '09:20', type: 'call', callDirection: 'missed', callMediaType: 'video' },
    { id: '6', text: '', sender: 'them', timestamp: '09:21', type: 'call', callDirection: 'incoming', callMediaType: 'audio', callDurationSeconds: 65 },
  ] as never);
  await mountChatForTest('neutral');
  applyTheme({ ...loadTheme(), mode: (dark ? 'dark' : 'light') as const, bgTint: 'neutral' });
  await new Promise((r) => setTimeout(r, 250));

  const toRgb = makeToRgb();
  /** Echte Fläche hinter el: den Baum hoch, jede Schicht korrekt überlagern. */
  function bgOf(el: Element): number[] {
    const stack: [number, number, number, number][] = [];
    let cur: Element | null = el;
    while (cur) {
      const c = toRgb(getComputedStyle(cur).backgroundColor);
      if (c[3] > 0) stack.push(c);
      if (c[3] >= 0.999) break;
      cur = cur.parentElement;
    }
    let base = [255, 255, 255];
    for (let i = stack.length - 1; i >= 0; i--) base = over(stack[i], base);
    return base;
  }

  const host = document.getElementById('chat-host')!;
  const out: { text: string; ratio: number; size: number; bold: boolean }[] = [];
  for (const el of [...host.querySelectorAll('p,span,h1,h3,h4,button,a,mark,label')]) {
    const txt = (el.textContent ?? '').trim();
    if (!txt || el.children.length > 0) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') continue;
    const r = (el as HTMLElement).getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const bg = bgOf(el);
    // Deckkraft der Kette (opacity-80 usw.) auf die Schrift anrechnen.
    let op = 1;
    for (let n: Element | null = el; n; n = n.parentElement) op *= Number(getComputedStyle(n).opacity || 1);
    const fg = toRgb(cs.color);
    const eff = over([fg[0], fg[1], fg[2], fg[3] * op], bg);
    const [hi, lo] = [relLum(eff), relLum(bg)].sort((a, b) => b - a);
    out.push({
      text: txt.slice(0, 28),
      ratio: Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100,
      size: parseFloat(cs.fontSize),
      bold: Number(cs.fontWeight) >= 700,
    });
  }
  const small: string[] = [];
  for (const el of [...host.querySelectorAll('button,a[href],textarea,input')]) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = (el as HTMLElement).getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    if (r.width < 43.5 || r.height < 43.5) {
      small.push(`${el.tagName}[${el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 18)}] ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
  }
  const unnamed = [...host.querySelectorAll('button,a[href],textarea,input')]
    .filter((el) => getComputedStyle(el).display !== 'none')
    .filter((el) => !(el.getAttribute('aria-label') ?? '').trim() && !(el.textContent ?? '').trim() && !el.getAttribute('aria-labelledby'))
    .map((el) => el.tagName + '.' + String(el.className).slice(0, 30));
  return { out, small, unnamed };
}
