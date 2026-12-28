import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { parseText } from '@/app/lib/text-format';
import { applyFormat, setBoxTone } from '@/app/lib/diary-format';
import { htmlToNotation } from '@/app/lib/paste-notation';

/**
 * 3400da (cards 0.1.102 piece 8, 0.1.28 „box", 0.1.25): a founder formats a
 * long text of the house page. Runs on the device's own engine: the bar's
 * writing (hint box, its colour), how the page reads it (box, kept line, no
 * link) and the paste from a web page — the WebView's own DOMParser, which
 * differs between the shells. Nothing leaves the device.
 */
export default scenarioOf({
  id: 'house.page-text',
  texts: {
    title: 'Haus-Seite: Text formatieren',
    steps: {
      write: 'Hinweis-Kasten setzen und färben',
      page: 'Seite liest Kasten und Zeilen',
      paste: 'Einfügen aus einer Webseite',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const text = await ctx.step('write', async () => {
      const r = applyFormat('Heute zu\nmorgen auf', 0, 18, 'callout');
      if (r.text !== '> [gelb] Heute zu\n> morgen auf') throw new Error(`Hinweis-Kasten: ${JSON.stringify(r.text)}`);
      const rot = setBoxTone(r.text, 12, 'rot');
      if (rot?.text !== '> [rot] Heute zu\n> morgen auf') throw new Error(`Farbe: ${JSON.stringify(rot?.text)}`);
      return rot.text;
    });
    await ctx.step('page', async () => {
      const [box] = parseText(`${text}\n\n[Seite](https://example.org)`, { boxes: true, keepBreaks: true, links: false });
      if (box?.kind !== 'box' || box.tone !== 'rot') throw new Error(`kein roter Kasten: ${box?.kind}`);
      if (!box.paragraphs[0].some((n) => n.kind === 'break')) throw new Error('die Zeile im Kasten ging verloren');
      const rest = parseText('[Seite](https://example.org)', { links: false })[0];
      if (rest?.kind !== 'paragraph' || rest.children.some((n) => n.kind === 'link')) throw new Error('ein Link im Text');
    });
    await ctx.step('paste', async () => {
      const n = htmlToNotation('<h2>Titel</h2><ul><li>eins</li></ul><p><b>fett</b></p>');
      if (n !== '## Titel\n\n- eins\n\n**fett**') throw new Error(`Einfügen: ${JSON.stringify(n)}`);
    });
  },
});
