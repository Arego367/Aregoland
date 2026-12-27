/**
 * 6972 (cards 0.1.5, 0.1.36) — a fold-out card shows its icon, its title and
 * the arrow. A long title runs onto a second line, then ends in dots; the card
 * does not get higher for the second line, and nothing stands under the title.
 * The real `CollapsibleSection` and `SectionRow` are drawn on a phone's width
 * (360 px), and the QR page's card with a made-up code. Nothing of the
 * person's is read, nothing is stored or sent.
 */
import { createElement, type ComponentProps } from 'react';
import { flushSync } from 'react-dom';
import { Layers } from 'lucide-react';
import i18n from '@/i18n/i18n';
import CollapsibleSection, { SectionRow } from '@/app/components/CollapsibleSection';
import OwnQrCodeCard, { type OwnContactCode } from '@/app/components/OwnQrCodeCard';
import SectionTile from '@/app/components/SectionTile';
import { breathe, probeRoot } from '@/app/lib/testmode/probe-root';

const PHONE = 'position:fixed;left:-10000px;top:0;width:360px;height:640px;padding:0 16px;visibility:hidden';
const SLACK = 1;
/** What a line box may stand past the clamp without a line being cut off. */
const INK = 4;

const SHORT = 'Farbe';
const LONG = 'Kalender aus gemeinsamen Häusern';
const ENDLESS = 'Sommerfest der ganzen Nachbarschaft mit Kuchen, Musik und einem langen Abend am Feuer im Garten hinter dem Haus';

export type CardTitleStep = 'long' | 'cut' | 'row' | 'qr';

const nothing = () => {};

interface Drawn { height: number; lines: number; cutOff: number; sideways: number }

function draw(signal: AbortSignal, text: string, row: boolean): Drawn {
  const { host, root, done } = probeRoot(signal, PHONE);
  try {
    const base = { variant: 'card' as const, title: text, leading: createElement(SectionTile, { icon: Layers, tone: 'blue' }) };
    flushSync(() => root.render(row
      ? createElement(SectionRow, base)
      : createElement(CollapsibleSection, { ...base, isOpen: false, onToggle: nothing, children: null })));
    const card = host.firstElementChild;
    const title = [...host.querySelectorAll<HTMLElement>('div')].find((d) => d.firstChild?.nodeType === Node.TEXT_NODE);
    if (!card || !title) throw new Error(`„${text}“: Karte oder Titel fehlt`);
    if (host.textContent !== text) throw new Error(`auf der Karte steht „${host.textContent}“ statt nur „${text}“`);
    return {
      height: card.getBoundingClientRect().height,
      lines: Math.round(title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight)),
      cutOff: title.scrollHeight - title.clientHeight,
      sideways: title.scrollWidth - title.clientWidth,
    };
  } finally { done(); }
}

function stands(text: string, d: Drawn, height: number): void {
  if (d.lines !== 2) throw new Error(`„${text}“ steht auf ${d.lines} Zeile(n) statt 2`);
  if (d.sideways > SLACK) throw new Error(`„${text}“ ist an der Seite abgeschnitten (${d.sideways} px)`);
  if (Math.abs(d.height - height) > SLACK) throw new Error(`„${text}“: die Karte ist ${d.height} px hoch statt ${height}`);
}

/** The QR page's own card, closed: its header says the title and nothing else. */
function qrCard(signal: AbortSignal): void {
  const code = {
    displayId: 'AL-PRUEF-0000', displayName: 'Prüf', qrRef: { current: null }, shortCode: 'ABC234', shortCodePresence: null,
    shortCodeMs: 60_000, shortCodeLoading: false, shortCodeError: '', shortCodeExpired: false,
    regenerate: nothing, handleShare: nothing, handleDownload: nothing,
  } as unknown as OwnContactCode;
  const { host, root, done } = probeRoot(signal, PHONE);
  try {
    const props: ComponentProps<typeof OwnQrCodeCard> = { code, isOpen: false, onToggle: nothing, onOpenProfile: nothing };
    flushSync(() => root.render(createElement(OwnQrCodeCard, props)));
    const want = i18n.t('qrScreen.qrBoxTitle');
    if (host.textContent !== want) throw new Error(`auf der Karte steht „${host.textContent}“ statt nur „${want}“`);
  } finally { done(); }
}

export async function checkCardTitle(step: CardTitleStep, signal: AbortSignal): Promise<void> {
  await breathe(signal);
  if (step === 'qr') return qrCard(signal);
  const row = step === 'row';
  const short = draw(signal, SHORT, row);
  if (short.lines !== 1) throw new Error(`„${SHORT}“ steht auf ${short.lines} Zeilen`);
  const text = step === 'cut' ? ENDLESS : LONG;
  const d = draw(signal, text, row);
  stands(text, d, short.height);
  if (step !== 'cut' && d.cutOff > INK) throw new Error(`„${text}“ ist nach zwei Zeilen abgeschnitten (${d.cutOff} px)`);
}
