import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { TextField as TextFieldPlain } from '@/public-page/plain';
import { createElement, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { Smile } from 'lucide-react';
import AppMenu, { AppMenuDotsButton } from '@/app/components/AppMenu';
import ProfileAvatar from '@/app/components/ProfileAvatar';

/**
 * 3636: toggle and menu buttons keep their names on Android (0.3, 0.1.33).
 * Chromium's Android bridge drops an `aria-label` on a toggle (`aria-pressed`)
 * or popup button (`aria-haspopup`) into supplementalDescription; only a name
 * from the content reaches `text=`. This renders the shared triggers in this
 * device's bundle — the header avatar, the „…" button, the emoji switch of the
 * chat line — and then reads every such button on the screen that is open.
 * What TalkBack speaks stays the checklist's part (P93).
 */
export default scenarioOf({
  id: 'connection.button-names',
  texts: {
    title: 'Knöpfe tragen ihren Namen',
    steps: {
      menu: 'Menü-Knöpfe nennen sich im Inhalt',
      toggle: 'Emoji-Schalter nennt sich im Inhalt',
      screen: 'Umschalter und Menü-Knöpfe auf dem offenen Bildschirm',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    // The name from the content, as the accessibility tree reads it: an
    // `aria-hidden` part (the avatar's initials) is no part of it.
    const named = (b: Element) => {
      const copy = b.cloneNode(true) as Element;
      copy.querySelectorAll('[aria-hidden="true"]').forEach((h) => h.remove());
      return copy.textContent?.trim() ?? '';
    };
    const unnamed = (b: Element) => {
      if (b.hasAttribute('aria-label')) return `„${b.getAttribute('aria-label')}" als aria-label`;
      if (!named(b)) return 'ohne Namen';
      return null;
    };
    const rendered = (element: ReactElement) => {
      const { host: probe, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;visibility:hidden');
      flushSync(() => root.render(element));
      return { probe, done };
    };
    const expectName = (probe: HTMLElement, selector: string, want: string) => {
      const b = probe.querySelector(selector);
      if (!b) throw new Error(`kein Knopf ${selector} gezeichnet`);
      const wrong = unnamed(b);
      if (wrong) throw new Error(`„${want}": ${wrong}`);
      if (named(b) !== want) throw new Error(`„${want}" trägt „${named(b)}"`);
    };
    await ctx.step('menu', async () => {
      const menu = i18n.t('common.menu');
      const more = i18n.t('cloud.entryMenu', { name: 'Testlauf' });
      const avatar = rendered(createElement(AppMenu, { trigger: createElement(ProfileAvatar, { label: menu }), actions: [] }));
      try { expectName(avatar.probe, 'button[aria-haspopup]', menu); } finally { avatar.done(); }
      const dots = rendered(createElement(AppMenu, { trigger: createElement(AppMenuDotsButton, { label: more }), actions: [] }));
      try { expectName(dots.probe, 'button[aria-haspopup]', more); } finally { dots.done(); }
    });
    await ctx.step('toggle', async () => {
      const emoji = i18n.t('chat.emoji.insert');
      const field = rendered(createElement(TextFieldPlain, {
        form: 'multiline', ariaLabel: i18n.t('chat.input.label'), value: '', onChange: () => {},
        buttons: [{ icon: Smile, label: emoji, onClick: () => {}, pressed: true, side: 'start' }],
      }));
      try { expectName(field.probe, 'button[aria-pressed]', emoji); } finally { field.done(); }
    });
    await ctx.step('screen', async () => {
      const popup = (b: Element) => b.hasAttribute('aria-haspopup') && !['dialog', 'false'].includes(b.getAttribute('aria-haspopup')!);
      const bad = [...document.querySelectorAll('button, [role="button"]')]
        .filter((b) => b.hasAttribute('aria-pressed') || popup(b))
        .map((b) => ({ b, wrong: unnamed(b) }))
        .filter((x) => x.wrong);
      if (bad.length) throw new Error(bad.slice(0, 4).map((x) => `${x.b.tagName.toLowerCase()}: ${x.wrong}`).join('; '));
    });
  },
});
